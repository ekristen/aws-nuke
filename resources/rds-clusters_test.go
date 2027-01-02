package resources

import (
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/aws/aws-sdk-go/aws"         //nolint:staticcheck
	"github.com/aws/aws-sdk-go/aws/awserr"  //nolint:staticcheck
	"github.com/aws/aws-sdk-go/aws/request" //nolint:staticcheck
	"github.com/aws/aws-sdk-go/service/rds" //nolint:staticcheck

	liberror "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/registry"
	libsettings "github.com/ekristen/libnuke/pkg/settings"

	"github.com/ekristen/aws-nuke/v3/pkg/awsutil"
)

const (
	describeCluster = "DescribeDBClusters"
	startCluster    = "StartDBCluster"
	modifyCluster   = "ModifyDBCluster"
	deleteCluster   = "DeleteDBCluster"
)

type mockRDSDBCluster struct {
	status string
	calls  []string
	fail   string
	err    error
}

func newMockRDSDBCluster(t *testing.T, status string, protected bool) (*RDSDBCluster, *mockRDSDBCluster) {
	t.Helper()
	mock := &mockRDSDBCluster{status: status}
	svc := rds.New(testListerOpts.Session, aws.NewConfig().WithRegion("us-east-2"))
	svc.Handlers.Clear()
	svc.Handlers.Send.PushBack(func(req *request.Request) {
		mock.calls = append(mock.calls, req.Operation.Name)
		switch input := req.Params.(type) {
		case *rds.DescribeDBClustersInput:
			assert.Equal(t, "test-cluster", aws.StringValue(input.DBClusterIdentifier))
			if mock.status != "" {
				req.Data.(*rds.DescribeDBClustersOutput).DBClusters = []*rds.DBCluster{{Status: aws.String(mock.status)}}
			}
		case *rds.StartDBClusterInput:
			assert.Equal(t, "test-cluster", aws.StringValue(input.DBClusterIdentifier))
		case *rds.ModifyDBClusterInput:
			assert.Equal(t, "test-cluster", aws.StringValue(input.DBClusterIdentifier))
			assert.Equal(t, aws.Bool(false), input.DeletionProtection)
		case *rds.DeleteDBClusterInput:
			assert.Equal(t, "test-cluster", aws.StringValue(input.DBClusterIdentifier))
			assert.Equal(t, aws.Bool(true), input.SkipFinalSnapshot)
		default:
			t.Fatalf("unexpected RDS operation %s", req.Operation.Name)
		}
		if req.Operation.Name == mock.fail {
			req.Error = mock.err
		}
	})
	return &RDSDBCluster{svc: svc, id: "test-cluster", deletionProtection: protected}, mock
}

func Test_Mock_RDSDBCluster_Default(t *testing.T) {
	for _, setting := range []*libsettings.Setting{nil, {}, {"StartClusterToDelete": false}} {
		cluster, mock := newMockRDSDBCluster(t, "stopped", true)
		cluster.Settings(setting)
		require.NoError(t, cluster.Remove(t.Context()))
		require.NoError(t, cluster.HandleWait(t.Context()))
		assert.Equal(t, []string{modifyCluster, deleteCluster}, mock.calls)
	}
}

func Test_Mock_RDSDBCluster_StartClusterToDelete(t *testing.T) {
	assert.Contains(t, registry.GetRegistration(RDSDBClusterResource).Settings, "StartClusterToDelete")
	cluster, mock := newMockRDSDBCluster(t, "stopped", true)
	cluster.Settings(&libsettings.Setting{"StartClusterToDelete": true})
	require.NoError(t, cluster.Remove(t.Context()))
	assert.Equal(t, []string{describeCluster, startCluster}, mock.calls)

	mock.status = rdsClusterStarting
	mock.calls = nil
	assert.Equal(t, liberror.ErrWaitResource("waiting for cluster to start"), cluster.HandleWait(t.Context()))
	assert.Equal(t, []string{describeCluster}, mock.calls)

	mock.status = rdsClusterAvailable
	mock.calls = nil
	require.NoError(t, cluster.HandleWait(t.Context()))
	assert.Equal(t, []string{describeCluster, modifyCluster, deleteCluster}, mock.calls)

	mock.calls = nil
	require.NoError(t, cluster.HandleWait(t.Context()))
	assert.Equal(t, []string{describeCluster}, mock.calls)

	mock.status = awsutil.StateDeleting
	assert.Equal(t, liberror.ErrWaitResource("waiting for cluster to delete"), cluster.HandleWait(t.Context()))
	mock.fail = describeCluster
	mock.err = awserr.New(rds.ErrCodeDBClusterNotFoundFault, "gone", nil)
	assert.NoError(t, cluster.HandleWait(t.Context()))
}

func Test_Mock_RDSDBCluster_Remove(t *testing.T) {
	for _, tc := range []struct {
		name      string
		status    string
		protected bool
		calls     []string
	}{
		{"stopped", "stopped", false, []string{describeCluster, startCluster}},
		{"starting", "starting", true, []string{describeCluster}},
		{"available", "available", false, []string{describeCluster, deleteCluster}},
		{"protected", "available", true, []string{describeCluster, modifyCluster, deleteCluster}},
		{"inaccessible", "inaccessible-encryption-credentials-recoverable", false, []string{describeCluster, deleteCluster}},
		{"deleting", "deleting", true, []string{describeCluster}},
		{"empty", "", true, []string{describeCluster}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			cluster, mock := newMockRDSDBCluster(t, tc.status, tc.protected)
			cluster.Settings(&libsettings.Setting{"StartClusterToDelete": true})
			require.NoError(t, cluster.Remove(t.Context()))
			assert.Equal(t, tc.calls, mock.calls)
		})
	}
}

func Test_Mock_RDSDBCluster_AlreadyStarting(t *testing.T) {
	cluster, mock := newMockRDSDBCluster(t, "starting", false)
	cluster.Settings(&libsettings.Setting{"StartClusterToDelete": true})
	require.NoError(t, cluster.Remove(t.Context()))
	assert.Equal(t, []string{describeCluster}, mock.calls)

	mock.status = rdsClusterAvailable
	mock.calls = nil
	mock.fail = deleteCluster
	mock.err = errors.New("delete failed")
	assert.ErrorIs(t, cluster.HandleWait(t.Context()), mock.err)
	assert.Equal(t, []string{describeCluster, deleteCluster}, mock.calls)

	mock.fail = ""
	mock.calls = nil
	require.NoError(t, cluster.HandleWait(t.Context()))
	assert.Equal(t, []string{describeCluster, deleteCluster}, mock.calls)
}

func Test_Mock_RDSDBCluster_Errors(t *testing.T) {
	for _, tc := range []struct {
		fail   string
		status string
		calls  []string
	}{
		{describeCluster, "stopped", []string{describeCluster}},
		{startCluster, "stopped", []string{describeCluster, startCluster}},
		{modifyCluster, "available", []string{describeCluster, modifyCluster}},
		{deleteCluster, "available", []string{describeCluster, modifyCluster, deleteCluster}},
	} {
		t.Run(tc.fail+"/NotFound", func(t *testing.T) {
			cluster, mock := newMockRDSDBCluster(t, tc.status, true)
			cluster.Settings(&libsettings.Setting{"StartClusterToDelete": true})
			mock.fail = tc.fail
			mock.err = awserr.New(rds.ErrCodeDBClusterNotFoundFault, "gone", nil)
			require.NoError(t, cluster.Remove(t.Context()))
			assert.Equal(t, tc.calls, mock.calls)

			mock.status = rdsClusterAvailable
			mock.fail = ""
			mock.calls = nil
			require.NoError(t, cluster.HandleWait(t.Context()))
			assert.Equal(t, []string{describeCluster}, mock.calls)
		})
		t.Run(tc.fail+"/AccessDenied", func(t *testing.T) {
			cluster, mock := newMockRDSDBCluster(t, tc.status, true)
			cluster.Settings(&libsettings.Setting{"StartClusterToDelete": true})
			mock.fail = tc.fail
			mock.err = errors.New("access denied")
			assert.ErrorIs(t, cluster.Remove(t.Context()), mock.err)
			assert.Equal(t, tc.calls, mock.calls)
			if tc.fail == describeCluster {
				assert.ErrorIs(t, cluster.HandleWait(t.Context()), mock.err)
			}
		})
	}
}

func Test_Mock_RDSDBCluster_Properties(t *testing.T) {
	cluster := &RDSDBCluster{
		id:                 "test-cluster",
		deletionProtection: true,
		tags:               []*rds.Tag{{Key: aws.String("Environment"), Value: aws.String("test")}},
	}
	props := cluster.Properties()
	assert.Equal(t, "test-cluster", cluster.String())
	assert.Equal(t, "test-cluster", props.Get("Identifier"))
	assert.Equal(t, "true", props.Get("Deletion Protection"))
	assert.Equal(t, "test", props.Get("tag:Environment"))
}
