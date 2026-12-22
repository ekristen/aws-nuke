package resources

import (
	"context"
	"fmt"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/assurance"
	assurancetypes "github.com/aws/aws-sdk-go-v2/service/assurance/types"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_assurance"
	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const (
	testAssuranceEnvARN1 = "arn:aws:assurance:us-east-1:012345678901:environment/env-1"
	testAssuranceEnvARN2 = "arn:aws:assurance:us-east-1:012345678901:environment/env-2"
)

// assuranceTestOpts are lister options for a region AWS Assurance is in. testListerOpts uses us-east-2, which it
// isn't in.
var assuranceTestOpts = &nuke.ListerOpts{
	Region: &nuke.Region{
		Name: "us-east-1",
	},
	AccountID: testListerOpts.AccountID,
	Logger:    testListerOpts.Logger,
}

// assuranceUnsupportedOpts are lister options for a region AWS Assurance isn't in.
var assuranceUnsupportedOpts = testListerOpts

var (
	testAssuranceNotFound = &assurancetypes.ResourceNotFoundException{Message: ptr.String("not found")}
	testAssuranceDenied   = &assurancetypes.AccessDeniedException{Message: ptr.String("denied")}
	testAssuranceThrottle = &assurancetypes.ThrottlingException{Message: ptr.String("slow down")}
)

// expectAssuranceEnvironments expects one ListEnvironments call that returns the given environments.
func expectAssuranceEnvironments(mockSvc *mock_assurance.MockAssuranceAPI,
	envs ...assurancetypes.EnvironmentSummary) *gomock.Call {
	return mockSvc.EXPECT().
		ListEnvironments(gomock.Any(), gomock.Eq(&assurance.ListEnvironmentsInput{
			MaxResults: ptr.Int32(1000),
		}), gomock.Any()).
		Return(&assurance.ListEnvironmentsOutput{Environments: envs}, nil)
}

func testAssuranceEnv(arn, name string) assurancetypes.EnvironmentSummary {
	return assurancetypes.EnvironmentSummary{
		EnvironmentArn:  ptr.String(arn),
		EnvironmentId:   ptr.String(name + "-id"),
		EnvironmentName: ptr.String(name),
		Status:          assurancetypes.EnvironmentStatusCreated,
	}
}

func Test_Mock_Assurance_IsSupportedRegion(t *testing.T) {
	a := &Assurance{}

	// Every region the service is in must be listed, or resources there would be skipped silently.
	supported := []string{"us-east-1", "us-west-2", "ap-northeast-1", "ap-southeast-2", "eu-west-1"}
	for _, region := range supported {
		assert.True(t, a.IsSupportedRegion(region), region)
	}

	unsupported := []string{"us-east-2", "us-west-1", "eu-central-1", "ap-south-1", "us-gov-west-1", "cn-north-1", ""}
	for _, region := range unsupported {
		assert.False(t, a.IsSupportedRegion(region), region)
	}
}

func Test_Mock_Assurance_Environments(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListEnvironments(gomock.Any(), gomock.Eq(&assurance.ListEnvironmentsInput{
				MaxResults: ptr.Int32(1000),
			}), gomock.Any()).
			Return(&assurance.ListEnvironmentsOutput{
				Environments: []assurancetypes.EnvironmentSummary{testAssuranceEnv(testAssuranceEnvARN1, "env-1")},
				NextToken:    ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListEnvironments(gomock.Any(), gomock.Eq(&assurance.ListEnvironmentsInput{
				MaxResults: ptr.Int32(1000),
				NextToken:  ptr.String("page-2"),
			}), gomock.Any()).
			Return(&assurance.ListEnvironmentsOutput{
				Environments: []assurancetypes.EnvironmentSummary{testAssuranceEnv(testAssuranceEnvARN2, "env-2")},
			}, nil),
	)

	envs, err := assuranceEnvironments(context.TODO(), mockSvc)
	a.NoError(err)
	a.Len(envs, 2)
	a.Equal(testAssuranceEnvARN1, *envs[0].EnvironmentArn)
	a.Equal(testAssuranceEnvARN2, *envs[1].EnvironmentArn)
}

func Test_Mock_Assurance_EnvironmentsError(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	mockSvc.EXPECT().
		ListEnvironments(gomock.Any(), gomock.Any(), gomock.Any()).
		Return(nil, testAssuranceDenied)

	envs, err := assuranceEnvironments(context.TODO(), mockSvc)
	a.ErrorIs(err, testAssuranceDenied)
	a.Nil(envs)
}

func Test_Mock_Assurance_DeletionRemove(t *testing.T) {
	a := assert.New(t)

	d := &assuranceDeletion{}

	// A failed delete is returned as is and doesn't count as an attempt.
	a.ErrorIs(d.remove("thing", func() error { return testAssuranceDenied }), testAssuranceDenied)
	a.Equal(0, d.attempts)
	a.ErrorIs(d.wait("thing"), testAssuranceDenied)
	a.Equal(0, d.polls)

	// A delete that finds the resource gone counts as removed and as an attempt.
	a.NoError(d.remove("thing", func() error { return fmt.Errorf("wrapped: %w", testAssuranceNotFound) }))
	a.Equal(1, d.attempts)
	a.NoError(d.wait("thing"))
	a.Equal(1, d.polls)

	// An accepted delete clears the last error and starts a new wait.
	a.NoError(d.remove("thing", func() error { return nil }))
	a.Equal(2, d.attempts)
	a.Equal(0, d.polls)

	a.NoError(d.remove("thing", func() error { return nil }))
	a.Equal(assuranceMaxDeleteAttempts, d.attempts)

	// Once the cap is reached the delete isn't run again, and the same error comes from both calls.
	capErr := d.remove("thing", func() error {
		t.Fatal("delete must not be called after the last attempt")
		return nil
	})
	a.EqualError(capErr, fmt.Sprintf("thing deletion did not complete after %d attempts", assuranceMaxDeleteAttempts))
	a.ErrorIs(d.wait("thing"), capErr)
	a.Equal(assuranceMaxDeleteAttempts, d.attempts)
}

func Test_Mock_Assurance_DeletionWaitCap(t *testing.T) {
	a := assert.New(t)

	d := &assuranceDeletion{}
	a.NoError(d.remove("thing", func() error { return nil }))

	for range assuranceMaxWaitPolls {
		a.NoError(d.wait("thing"))
	}

	err := d.wait("thing")
	a.EqualError(err, fmt.Sprintf("thing still exists %d checks after its delete was accepted", assuranceMaxWaitPolls))

	// A new accepted delete starts a new count.
	a.NoError(d.remove("thing", func() error { return nil }))
	a.NoError(d.wait("thing"))
	a.Equal(1, d.polls)
}
