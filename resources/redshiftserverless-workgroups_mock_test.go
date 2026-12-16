package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/redshiftserverless"
	rstypes "github.com/aws/aws-sdk-go-v2/service/redshiftserverless/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_redshiftserverless"
)

func newMockRedshiftServerlessWorkgroup(t *testing.T) (*RedshiftServerlessWorkgroup,
	*mock_redshiftserverless.MockRedshiftServerlessAPI) {
	ctrl := gomock.NewController(t)
	mockSvc := mock_redshiftserverless.NewMockRedshiftServerlessAPI(ctrl)

	return &RedshiftServerlessWorkgroup{
		svc: mockSvc,
		workgroup: &rstypes.Workgroup{
			WorkgroupName: ptr.String("test-workgroup"),
			NamespaceName: ptr.String("test-namespace"),
		},
	}, mockSvc
}

func Test_Mock_RedshiftServerlessWorkgroup_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	mockSvc := mock_redshiftserverless.NewMockRedshiftServerlessAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListWorkgroups(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(&redshiftserverless.ListWorkgroupsOutput{
				Workgroups: []rstypes.Workgroup{{WorkgroupName: ptr.String("wg-1")}},
				NextToken:  ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListWorkgroups(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(&redshiftserverless.ListWorkgroupsOutput{
				Workgroups: []rstypes.Workgroup{{WorkgroupName: ptr.String("wg-2")}},
			}, nil),
	)

	lister := &RedshiftServerlessWorkgroupLister{svc: mockSvc}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)
	a.Equal("wg-1", resources[0].(*RedshiftServerlessWorkgroup).String())
	a.Equal("wg-2", resources[1].(*RedshiftServerlessWorkgroup).String())
}

func Test_Mock_RedshiftServerlessWorkgroup_Properties(t *testing.T) {
	a := assert.New(t)
	now := time.Now()

	workgroup := RedshiftServerlessWorkgroup{
		workgroup: &rstypes.Workgroup{
			WorkgroupName: ptr.String("test-workgroup"),
			NamespaceName: ptr.String("test-namespace"),
			CreationDate:  &now,
		},
	}

	props := workgroup.Properties()
	a.Equal("test-workgroup", props.Get("WorkgroupName"))
	a.Equal("test-namespace", props.Get("Namespace"))
	a.Equal(now.String(), props.Get("CreationDate"))
}

func Test_Mock_RedshiftServerlessWorkgroup_Remove_NamespaceNotRegistered(t *testing.T) {
	a := assert.New(t)
	workgroup, mockSvc := newMockRedshiftServerlessWorkgroup(t)

	expectGetNamespace(mockSvc, ptr.String("DEREGISTERED"))

	mockSvc.EXPECT().
		DeleteWorkgroup(gomock.Any(), &redshiftserverless.DeleteWorkgroupInput{
			WorkgroupName: ptr.String("test-workgroup"),
		}).
		Return(&redshiftserverless.DeleteWorkgroupOutput{}, nil)

	a.Nil(workgroup.Remove(context.TODO()))
}

func Test_Mock_RedshiftServerlessWorkgroup_Remove_HoldsWhileNamespaceRegistered(t *testing.T) {
	a := assert.New(t)
	workgroup, mockSvc := newMockRedshiftServerlessWorkgroup(t)

	expectGetNamespace(mockSvc, ptr.String("REGISTERED"))

	err := workgroup.Remove(context.TODO())

	var holdErr liberrors.ErrHoldResource
	a.True(errors.As(err, &holdErr))
	a.EqualError(err, "waiting for namespace lake formation deregistration")
}

func Test_Mock_RedshiftServerlessWorkgroup_Remove_NamespaceNotFound(t *testing.T) {
	a := assert.New(t)
	workgroup, mockSvc := newMockRedshiftServerlessWorkgroup(t)

	mockSvc.EXPECT().
		GetNamespace(gomock.Any(), gomock.Any()).
		Return(nil, &rstypes.ResourceNotFoundException{Message: ptr.String("not found")})

	mockSvc.EXPECT().
		DeleteWorkgroup(gomock.Any(), gomock.Any()).
		Return(&redshiftserverless.DeleteWorkgroupOutput{}, nil)

	a.Nil(workgroup.Remove(context.TODO()))
}

func Test_Mock_RedshiftServerlessWorkgroup_Remove_GetNamespaceError(t *testing.T) {
	a := assert.New(t)
	workgroup, mockSvc := newMockRedshiftServerlessWorkgroup(t)

	mockSvc.EXPECT().
		GetNamespace(gomock.Any(), gomock.Any()).
		Return(nil, errors.New("get failed"))

	a.EqualError(workgroup.Remove(context.TODO()), "get failed")
}

func Test_Mock_RedshiftServerlessWorkgroup_Remove_DeleteError(t *testing.T) {
	a := assert.New(t)
	workgroup, mockSvc := newMockRedshiftServerlessWorkgroup(t)

	expectGetNamespace(mockSvc, nil)

	mockSvc.EXPECT().
		DeleteWorkgroup(gomock.Any(), gomock.Any()).
		Return(nil, &rstypes.ConflictException{Message: ptr.String("There is an operation running on the workgroup")})

	var conflict *rstypes.ConflictException
	a.True(errors.As(workgroup.Remove(context.TODO()), &conflict))
}
