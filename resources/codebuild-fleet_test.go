package resources

import (
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/codebuild"
	codebuildtypes "github.com/aws/aws-sdk-go-v2/service/codebuild/types"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_codebuild"
)

func Test_Mock_CodeBuildFleet_List(t *testing.T) {
	svc := mock_codebuild.NewMockCodeBuildAPI(gomock.NewController(t))
	ctx := t.Context()
	names := make([]string, 102)
	fleets := make([]codebuildtypes.Fleet, len(names))
	for i := range names {
		names[i] = fmt.Sprintf("fleet-%d", i)
		fleets[i].Name = &names[i]
	}

	token := aws.String("page-2")
	gomock.InOrder(
		svc.EXPECT().ListFleets(ctx, &codebuild.ListFleetsInput{}).
			Return(&codebuild.ListFleetsOutput{Fleets: names[:101], NextToken: token}, nil),
		svc.EXPECT().BatchGetFleets(ctx, &codebuild.BatchGetFleetsInput{Names: names[:100]}).
			Return(&codebuild.BatchGetFleetsOutput{Fleets: fleets[:100]}, nil),
		svc.EXPECT().BatchGetFleets(ctx, &codebuild.BatchGetFleetsInput{Names: names[100:101]}).
			Return(&codebuild.BatchGetFleetsOutput{Fleets: fleets[100:101]}, nil),
		svc.EXPECT().ListFleets(ctx, &codebuild.ListFleetsInput{NextToken: token}).
			Return(&codebuild.ListFleetsOutput{Fleets: names[101:]}, nil),
		svc.EXPECT().BatchGetFleets(ctx, &codebuild.BatchGetFleetsInput{Names: names[101:]}).
			Return(&codebuild.BatchGetFleetsOutput{Fleets: fleets[101:]}, nil),
	)

	lister := &CodeBuildFleetLister{svc: svc}
	resources, err := lister.List(ctx, testListerOpts)
	require.NoError(t, err)
	require.Len(t, resources, len(names))
	for i, item := range resources {
		assert.Equal(t, names[i], item.(*CodeBuildFleet).String())
	}
}

func Test_Mock_CodeBuildFleet_Properties(t *testing.T) {
	svc := mock_codebuild.NewMockCodeBuildAPI(gomock.NewController(t))
	ctx := t.Context()
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	modified := created.Add(time.Hour)
	arn := aws.String("arn:aws:codebuild:us-east-1:123456789012:fleet/example")
	names := []string{"example", "gone"}

	svc.EXPECT().ListFleets(ctx, gomock.Any()).Return(&codebuild.ListFleetsOutput{Fleets: names}, nil)
	svc.EXPECT().BatchGetFleets(ctx, &codebuild.BatchGetFleetsInput{Names: names}).Return(&codebuild.BatchGetFleetsOutput{
		FleetsNotFound: []string{"gone"},
		Fleets: []codebuildtypes.Fleet{{
			Arn:             arn,
			Name:            aws.String("example"),
			Status:          &codebuildtypes.FleetStatus{StatusCode: codebuildtypes.FleetStatusCodeActive},
			EnvironmentType: codebuildtypes.EnvironmentTypeLinuxContainer,
			ComputeType:     codebuildtypes.ComputeTypeBuildGeneral1Small,
			BaseCapacity:    aws.Int32(3),
			Created:         &created,
			LastModified:    &modified,
			Tags: []codebuildtypes.Tag{
				{Key: aws.String("team"), Value: aws.String("build")},
				{Key: aws.String("missing")},
				{Value: aws.String("no key")},
			},
		}},
	}, nil)

	lister := &CodeBuildFleetLister{svc: svc}
	resources, err := lister.List(ctx, testListerOpts)
	require.NoError(t, err)
	require.Len(t, resources, 1)
	fleet := resources[0].(*CodeBuildFleet)
	assert.Equal(t, "example", fleet.String())
	assert.NoError(t, fleet.Filter())
	props := fleet.Properties()
	assert.Equal(t, *arn, props.Get("ARN"))
	assert.Equal(t, "example", props.Get("Name"))
	assert.Equal(t, "ACTIVE", props.Get("Status"))
	assert.Equal(t, "LINUX_CONTAINER", props.Get("EnvironmentType"))
	assert.Equal(t, "BUILD_GENERAL1_SMALL", props.Get("ComputeType"))
	assert.Equal(t, "3", props.Get("BaseCapacity"))
	assert.Equal(t, created.Format(time.RFC3339), props.Get("Created"))
	assert.Equal(t, modified.Format(time.RFC3339), props.Get("LastModified"))
	assert.Equal(t, "build", props.Get("tag:team"))
	assert.NotContains(t, props, "tag:missing")
	assert.NotContains(t, props, "tag:")

	svc.EXPECT().DeleteFleet(ctx, &codebuild.DeleteFleetInput{Arn: arn}).Return(&codebuild.DeleteFleetOutput{}, nil)
	assert.NoError(t, fleet.Remove(ctx))
}

func Test_Mock_CodeBuildFleet_NilFields(t *testing.T) {
	fleet := &CodeBuildFleet{}
	assert.Empty(t, fleet.String())
	assert.NoError(t, fleet.Filter())
	props := fleet.Properties()
	for _, key := range []string{"ARN", "Name", "Status", "EnvironmentType", "ComputeType", "BaseCapacity", "Created", "LastModified"} {
		assert.NotContains(t, props, key)
	}
	fleet.ARN = aws.String("arn:aws:codebuild:us-east-1:123456789012:fleet/unnamed")
	assert.Equal(t, *fleet.ARN, fleet.String())
}

func Test_Mock_CodeBuildFleet_Filter(t *testing.T) {
	for _, status := range []codebuildtypes.FleetStatusCode{
		codebuildtypes.FleetStatusCodeDeleting,
		codebuildtypes.FleetStatusCodePendingDeletion,
	} {
		t.Run(string(status), func(t *testing.T) {
			fleet := &CodeBuildFleet{Status: status}
			assert.Error(t, fleet.Filter())
		})
	}
}

func Test_Mock_CodeBuildFleet_ListErrors(t *testing.T) {
	ctx := t.Context()
	listErr := errors.New("list failed")
	batchErr := errors.New("batch failed")
	svc := mock_codebuild.NewMockCodeBuildAPI(gomock.NewController(t))
	lister := &CodeBuildFleetLister{svc: svc}

	svc.EXPECT().ListFleets(ctx, gomock.Any()).Return(nil, listErr)
	resources, err := lister.List(ctx, testListerOpts)
	assert.ErrorIs(t, err, listErr)
	assert.Nil(t, resources)

	svc.EXPECT().ListFleets(ctx, gomock.Any()).Return(&codebuild.ListFleetsOutput{Fleets: []string{"example"}}, nil)
	svc.EXPECT().BatchGetFleets(ctx, gomock.Any()).Return(nil, batchErr)
	resources, err = lister.List(ctx, testListerOpts)
	assert.ErrorIs(t, err, batchErr)
	assert.Nil(t, resources)
}

func Test_Mock_CodeBuildFleet_RemoveError(t *testing.T) {
	svc := mock_codebuild.NewMockCodeBuildAPI(gomock.NewController(t))
	fleet := &CodeBuildFleet{svc: svc, ARN: aws.String("arn:aws:codebuild:us-east-1:123456789012:fleet/example")}
	deleteErr := errors.New("delete failed")
	svc.EXPECT().DeleteFleet(t.Context(), &codebuild.DeleteFleetInput{Arn: fleet.ARN}).Return(nil, deleteErr)
	assert.ErrorIs(t, fleet.Remove(t.Context()), deleteErr)
}
